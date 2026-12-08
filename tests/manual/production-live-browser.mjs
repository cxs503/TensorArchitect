/** Real read-only HTTPS acceptance of the deployed professional production workbench.
 * Usage: node tests/manual/production-live-browser.mjs NEW_OUTPUT_DIRECTORY HTTPS_ORIGIN DEPLOYMENT_MANIFEST
 * Browser selectors: PLAYWRIGHT_MODULE / CHROMIUM_EXECUTABLE_PATH / CHROMIUM_MODULE.
 * Uses fresh anonymous sessions and public synthetic inputs. No remote inference or project writes.
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {inflateRawSync} from 'node:zlib';

const [outputArgument,originArgument,manifestArgument,...extra]=process.argv.slice(2);
if(!outputArgument||!originArgument||!manifestArgument||extra.length)throw new Error('Usage: node tests/manual/production-live-browser.mjs NEW_OUTPUT_DIRECTORY HTTPS_ORIGIN DEPLOYMENT_MANIFEST');
const targetURL=new URL(originArgument);
if(targetURL.protocol!=='https:'||targetURL.username||targetURL.password||targetURL.search||targetURL.hash||targetURL.pathname!=='/')throw new Error('Target must be an explicit HTTPS origin without credentials, path or query');
const origin=targetURL.origin,out=path.resolve(outputArgument);
const manifestBytes=fs.readFileSync(path.resolve(manifestArgument)),deployment=JSON.parse(manifestBytes);
if(deployment.format!=='tensorarchitect-cloudflare-deployment'||deployment.deploymentProfile!=='public'||!Array.isArray(deployment.assets))throw new Error('Expected a public Cloudflare deployment manifest');
const expectedAssets=new Map(deployment.assets.map(a=>[a.route,a]));
const expectedMissionWorkerSHA256=process.env.EXPECTED_MISSION_WORKER_SHA256;
assert.match(expectedMissionWorkerSHA256??'',/^[a-f0-9]{64}$/,'Set the exact published mission-worker.js SHA-256 in EXPECTED_MISSION_WORKER_SHA256');
const sha=data=>createHash('sha256').update(data).digest('hex');
const importModule=specifier=>import(path.isAbsolute(specifier)?pathToFileURL(specifier).href:specifier);
const {chromium}=await importModule(process.env.PLAYWRIGHT_MODULE??'playwright');
const launchOptions={headless:true};
if(process.env.CHROMIUM_EXECUTABLE_PATH)launchOptions.executablePath=path.resolve(process.env.CHROMIUM_EXECUTABLE_PATH);
else if(process.env.CHROMIUM_MODULE){
 const module=await importModule(process.env.CHROMIUM_MODULE),binary=module.default??module;
 if(typeof binary.executablePath!=='function'||!Array.isArray(binary.args))throw new Error('CHROMIUM_MODULE must expose executablePath() and args.');
 launchOptions.executablePath=await binary.executablePath();launchOptions.args=binary.args.filter(arg=>!['--single-process','--allow-running-insecure-content','--disable-site-isolation-trials','--disable-web-security'].includes(arg)&&!arg.startsWith('--disable-features=')&&!arg.startsWith('--enable-features='));
}
if(process.env.LIVE_QA_PROXY_URL){const proxy=new URL(process.env.LIVE_QA_PROXY_URL);if(!['http:','https:'].includes(proxy.protocol)||proxy.username||proxy.password||proxy.pathname!=='/'||proxy.search||proxy.hash)throw new Error('LIVE_QA_PROXY_URL must be a credential-free HTTP(S) proxy origin');launchOptions.proxy={server:proxy.origin};}
fs.mkdirSync(out,{recursive:false});
const report={format:'tensorarchitect-production-live-browser-validation',schemaVersion:1,startedAt:new Date().toISOString(),origin,scope:'Real remote HTTPS Chromium; fresh anonymous sessions; public synthetic professional examples; actual downloaded ZIP and local browser persistence. No private project, cloud project writes or model inference. Application acceptance does not constitute engineering approval.',checks:[],errors:[],requests:[],remoteSourceHashes:{},sourceHashScope:'Response bodies of static files actually requested from the live origin are compared with the exact supplied Cloudflare deployment manifest. Does not attest unrequested files or substitute for native CAD visual review.',deploymentManifestSHA256:sha(manifestBytes),expectedRelease:deployment.release,expectedMissionWorkerSHA256,reproductionScriptSHA256:sha(fs.readFileSync(new URL(import.meta.url)))};
const pass=(name,details={})=>report.checks.push({name,status:'passed',...details});
const responseTasks=[],sensitiveValues=new Set();
const redact=text=>{for(const value of sensitiveValues)if(value)text=text.replaceAll(value,'[visitor credential omitted]');return text;};
function verifyRemoteAsset(route,data,status,headers={}){
 const expected=expectedAssets.get(route==='/'?'/index.html':route);if(!expected)return;
 assert.equal(status,200,'live asset status '+route);assert.equal(data.length,expected.bytes,'live asset length '+route);assert.equal(sha(data),expected.sha256,'live asset digest '+route);
 if(headers.etag)assert.equal(headers.etag.replace(/^W\//,''),'"'+expected.sha256+'"','live ETag content identifier '+route);
 if(report.remoteSourceHashes[route])assert.equal(report.remoteSourceHashes[route],expected.sha256,'live asset changed '+route);
 report.remoteSourceHashes[route]=expected.sha256;
}
async function readBuild(context){
 const r=await context.request.get(origin+'/build-info.json?live-check='+Date.now(),{headers:{'Cache-Control':'no-cache'}});const bytes=await r.body();verifyRemoteAsset('/build-info.json',bytes,r.status(),r.headers());
 const b=JSON.parse(bytes);for(const [key,expected] of [['version',deployment.release.applicationVersion],['releaseId',deployment.release.releaseId],['sourceContentSHA256',deployment.release.sourceContentSHA256]])assert.equal(b[key],expected,'live build '+key);
 return{version:b.version,releaseId:b.releaseId,sourceRevision:b.sourceRevision,sourceContentSHA256:b.sourceContentSHA256,generatedAt:b.generatedAt};
}
async function protectContext(context){
 await context.route('**/*',route=>{
  const req=route.request(),url=new URL(req.url()),method=req.method();
  if(url.origin!==origin){report.errors.push('Blocked cross-origin request '+url.origin);return route.abort();}
  if(!['GET','HEAD'].includes(method)){report.errors.push('Blocked unintended write '+method+' '+url.pathname);return route.abort();}
  report.requests.push({method,path:url.pathname});return route.continue();
 });
 context.on('response',response=>{
  const url=new URL(response.url());if(url.origin!==origin||!expectedAssets.has(url.pathname==='/'?'/index.html':url.pathname))return;
  responseTasks.push((async()=>{try{verifyRemoteAsset(url.pathname,await response.body(),response.status(),response.headers());}catch(err){report.errors.push(err.message);}})());
 });
}

// These checks parse downloaded bytes without importing the production exporter.
const crcTable=Array.from({length:256},(_,i)=>{let n=i;for(let j=0;j<8;j++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
const crc32=bytes=>{let n=0xffffffff;for(const b of bytes)n=crcTable[(n^b)&255]^(n>>>8);return(n^0xffffffff)>>>0;};
const canonical=value=>value===null||typeof value!=='object'?JSON.stringify(value):Array.isArray(value)?'['+value.map(canonical).join(',')+']':'{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonical(value[key])).join(',')+'}';
const finite=(value,label)=>{assert.equal(typeof value,'number',label+' must be numeric (not a serialized non-finite null)');assert.ok(Number.isFinite(value),label+' must be finite');return value;};
const finiteVector=(value,size,label)=>{assert.ok(Array.isArray(value),label+' is an array');assert.equal(value.length,size,label+' length');value.forEach((n,i)=>finite(n,label+'['+i+']'));};
const sameMembers=(actual,expected,label)=>{assert.equal(new Set(actual).size,actual.length,label+' has no duplicate members');assert.deepEqual([...actual].sort(),[...expected].sort(),label+' exactly conserves members');};
const noApproval=record=>{for(const flag of ['engineeringApproved','regulatoryComplianceChecked','readyForConstruction'])assert.equal(record[flag],false,flag+' must remain false');};
function readZIP(bytes){
 let eocd=-1;for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--)if(bytes.readUInt32LE(i)===0x06054b50&&i+22+bytes.readUInt16LE(i+20)===bytes.length){eocd=i;break;}
 assert.ok(eocd>=0,'ZIP end record');assert.equal(bytes.readUInt16LE(eocd+4),0);assert.equal(bytes.readUInt16LE(eocd+6),0);
 const count=bytes.readUInt16LE(eocd+10),centralSize=bytes.readUInt32LE(eocd+12),centralStart=bytes.readUInt32LE(eocd+16);assert.equal(bytes.readUInt16LE(eocd+8),count);assert.equal(centralStart+centralSize,eocd);
 const entries=new Map(),localRanges=[];let at=centralStart;
 for(let i=0;i<count;i++){
  assert.ok(at+46<=eocd,'central directory bounds');assert.equal(bytes.readUInt32LE(at),0x02014b50);
  const flags=bytes.readUInt16LE(at+8),method=bytes.readUInt16LE(at+10),crc=bytes.readUInt32LE(at+16),compressed=bytes.readUInt32LE(at+20),size=bytes.readUInt32LE(at+24),nameLength=bytes.readUInt16LE(at+28),extraLength=bytes.readUInt16LE(at+30),commentLength=bytes.readUInt16LE(at+32),localAt=bytes.readUInt32LE(at+42),end=at+46+nameLength+extraLength+commentLength;
  assert.ok(end<=eocd,'central member bounds');const name=bytes.subarray(at+46,at+46+nameLength).toString('utf8');
  assert.equal(flags&1,0,'ZIP is not encrypted');assert.equal(bytes.readUInt16LE(at+34),0,'single-disk member');assert.ok(!entries.has(name),'unique ZIP entry');assert.ok(name&&!name.startsWith('/')&&!/[\\:\0]/.test(name)&&!name.split('/').some(p=>!p||p==='.'||p==='..'),'portable relative ZIP entry');
  assert.ok(localAt+30<=centralStart,'local header bounds');assert.equal(bytes.readUInt32LE(localAt),0x04034b50);assert.equal(bytes.readUInt16LE(localAt+6),flags,'local ZIP flags '+name);assert.equal(bytes.readUInt16LE(localAt+8),method,'local ZIP method '+name);
  if(!(flags&8)){assert.equal(bytes.readUInt32LE(localAt+14),crc,'local ZIP CRC '+name);assert.equal(bytes.readUInt32LE(localAt+18),compressed,'local ZIP compressed length '+name);assert.equal(bytes.readUInt32LE(localAt+22),size,'local ZIP length '+name);}
  const localNameLength=bytes.readUInt16LE(localAt+26),localExtraLength=bytes.readUInt16LE(localAt+28),start=localAt+30+localNameLength+localExtraLength;assert.equal(bytes.subarray(localAt+30,localAt+30+localNameLength).toString('utf8'),name);assert.ok(start+compressed<=centralStart,'local member bounds');localRanges.push([localAt,start+compressed]);
  const raw=bytes.subarray(start,start+compressed),data=method===0?raw:method===8?inflateRawSync(raw):null;assert.ok(data,'supported ZIP method');assert.equal(data.length,size);assert.equal(crc32(data),crc,'CRC '+name);entries.set(name,data);at=end;
 }
 assert.equal(at,eocd);localRanges.sort((a,b)=>a[0]-b[0]);for(let i=1;i<localRanges.length;i++)assert.ok(localRanges[i][0]>=localRanges[i-1][1],'ZIP member ranges do not overlap');return entries;
}
function jsonEntry(entries,name){assert.ok(entries.has(name),'archive contains '+name);return JSON.parse(entries.get(name).toString('utf8'));}
function verifyArchiveManifest(entries){
 const manifest=jsonEntry(entries,'manifest.json');assert.ok(Array.isArray(manifest.files));sameMembers(manifest.files.map(f=>f.name),[...entries.keys()].filter(name=>name!=='manifest.json'),'manifest');
 for(const file of manifest.files){const actual=entries.get(file.name);assert.equal(actual.length,file.bytes,'manifest byte length '+file.name);assert.match(file.sha256,/^[a-f0-9]{64}$/);assert.equal(sha(actual),file.sha256,'manifest hash '+file.name);}
 return manifest;
}
function verifyCADBatches(entries,manifest,index){
 const cad=jsonEntry(entries,'cad-batches/index.json'),sourceIndexSHA256=sha(canonical(index));
 assert.equal(cad.format,'tensorarchitect-cad-conversion-batch-index');assert.equal(cad.sourceWorkspaceSHA256,manifest.workspaceSHA256);assert.equal(cad.sourceDrawingIndexSHA256,sourceIndexSHA256);assert.equal(cad.projectKey,manifest.projectKey);
 assert.equal(cad.sourceDrawingCount,103);assert.equal(cad.packagedDrawingCount,103);assert.equal(cad.unconvertibleDrawingCount,0);assert.deepEqual(cad.unconvertible,[]);assert.equal(cad.batchCount,2);assert.equal(cad.allSourceDrawingsAccountedFor,true);assert.equal(cad.allSourceDrawingsPackaged,true);
 assert.equal(manifest.drawingCount,103);assert.equal(manifest.cadBatchCount,2);assert.equal(manifest.unconvertibleDrawingCount,0);assert.deepEqual(cad.batches.map(b=>b.drawingCount),[100,3]);
 const scopeFlags=['completeProductionDelivery','nativeInspectionPerformed','conversionPerformed','engineeringApproved','readyForConstruction'];for(const flag of scopeFlags)assert.equal(cad[flag],false,'CAD index '+flag);
 sameMembers([...entries.keys()].filter(name=>name.startsWith('cad-batches/')&&name.endsWith('.zip')),cad.batches.map(b=>b.name),'CAD batch files');
 const sourceById=new Map(index.map(row=>[row.id,row])),allIds=[],allPaths=[],batches=[];
 for(let i=0;i<cad.batches.length;i++){
  const batch=cad.batches[i],bytes=entries.get(batch.name);assert.equal(batch.batchNumber,i+1);assert.equal(batch.batchTotal,cad.batchCount);assert.equal(batch.completeProductionDelivery,false);assert.equal(batch.conversionPerformed,false);assert.equal(bytes.length,batch.bytes);assert.equal(sha(bytes),batch.sha256);assert.ok(bytes.length<=cad.limits.zipBytes);
  const inner=readZIP(bytes),nested=verifyArchiveManifest(inner),rows=jsonEntry(inner,'drawing-index.json');assert.equal(nested.format,'tensorarchitect-cad-conversion-batch');
  assert.equal(sha(inner.get('manifest.json')),batch.manifestSHA256);assert.equal(sha(inner.get('drawing-index.json')),batch.drawingIndexSHA256);
  for(const flag of scopeFlags)assert.equal(nested[flag],false,'CAD batch '+flag);
  assert.equal(nested.sourceWorkspaceSHA256,manifest.workspaceSHA256);assert.equal(nested.sourceDrawingIndexSHA256,sourceIndexSHA256);assert.equal(nested.projectKey,manifest.projectKey);assert.equal(nested.sourceDrawingCount,index.length);assert.equal(nested.batchNumber,i+1);assert.equal(nested.batchTotal,cad.batchCount);
  assert.equal(rows.length,batch.drawingCount);assert.equal(nested.drawingCount,rows.length);assert.ok(rows.length<=cad.limits.drawingCount);assert.deepEqual(rows.map(row=>row.id),batch.drawingIds);assert.deepEqual(rows.map(row=>row.dxf),batch.dxfPaths);
  const rowPaths=rows.flatMap(row=>[row.dxf,row.svg]);sameMembers([...inner.keys()],[...rowPaths,'drawing-index.json','manifest.json'],'only CAD drawings and metadata in batch '+batch.batchNumber);
  let dxfBytes=0;for(const row of rows){assert.deepEqual(row,sourceById.get(row.id),'CAD batch preserves full source sheet metadata');for(const name of [row.dxf,row.svg]){assert.deepEqual(inner.get(name),entries.get(name),'CAD batch preserves source bytes '+name);allPaths.push(name);}dxfBytes+=inner.get(row.dxf).length;assert.ok(inner.get(row.dxf).length<=cad.limits.dxfFileBytes);allIds.push(row.id);}
  assert.equal(dxfBytes,batch.dxfBytes);assert.equal(dxfBytes,nested.dxfBytes);assert.ok(dxfBytes<=cad.limits.dxfBytes);assert.ok(inner.get('drawing-index.json').length<=cad.limits.indexBytes);assert.ok(inner.get('manifest.json').length<=cad.limits.manifestBytes);
  batches.push({name:batch.name,drawingCount:rows.length,zipBytes:bytes.length,dxfBytes,crcEntryCount:inner.size,manifestHashCount:nested.files.length,sha256:batch.sha256,manifestSHA256:batch.manifestSHA256,drawingIndexSHA256:batch.drawingIndexSHA256});
 }
 sameMembers(allIds,index.map(row=>row.id),'103 drawing IDs across all CAD batches');sameMembers(allPaths,index.flatMap(row=>[row.dxf,row.svg]),'206 drawing files across all CAD batches');
 return{sourceDrawingIndexSHA256:sourceIndexSHA256,sourceDrawingCount:index.length,packagedDrawingCount:allIds.length,unconvertibleDrawingCount:cad.unconvertible.length,batchCount:batches.length,allDrawingBytesEqual:true,allSourceDrawingsAccountedFor:true,conversionPerformed:false,batches};
}
function countFiniteNumbers(value,label){
 if(typeof value==='number'){finite(value,label);return 1;}if(value===null||typeof value!=='object')return 0;
 return Object.entries(value).reduce((count,[key,item])=>count+countFiniteNumbers(item,label+'.'+key),0);
}
function verifyGeneratedProject(project,detail){
 assert.equal(detail.scope,'single-layer-straight-longitudinal-reinforcement');assert.equal(detail.calculation.selected.passed,true);assert.equal(detail.completeMemberDetailing,false);assert.equal(detail.anchorageDesigned,false);assert.equal(detail.bars.length,4);
 assert.equal(project.format,'tensorarchitect-building');const bars=project.bim.elements.filter(e=>e.category==='rebar');assert.equal(bars.length,4);sameMembers(bars.map(b=>b.id),detail.bars.map(b=>b.id),'generated BIM rebar IDs');
 for(const bar of bars){const actual=detail.bars.find(b=>b.id===bar.id),g=bar.geometry,property=name=>bar.properties.find(p=>p.set==='TA_Reinforcement'&&p.name===name)?.value;assert.equal(g.kind,'segment');assert.equal(g.section,'circle');assert.equal(g.wallThickness,0);near(finite(g.diameter,bar.id+' diameter'),finite(actual.diameterMm,bar.id+' result diameter')/1000);assert.equal(property('HostId'),detail.hostId);assert.equal(actual.hostId,detail.hostId);assert.equal(property('CompleteMemberDetailing'),false);assert.equal(property('CalculationInputSHA256'),detail.calculationSHA256);
  finiteVector(g.start,3,bar.id+' BIM start');finiteVector(g.end,3,bar.id+' BIM end');finiteVector(actual.start,3,bar.id+' result start');finiteVector(actual.end,3,bar.id+' result end');near(Math.hypot(...actual.end.map((v,i)=>v-actual.start[i])),actual.lengthM);near(Math.hypot(...g.end.map((v,i)=>v-g.start[i])),finite(actual.lengthM,bar.id+' result length'));near(finite(property('BarLength'),bar.id+' BIM length'),actual.lengthM);
 }
 return{barCount:bars.length,barIds:bars.map(b=>b.id),hostId:detail.hostId,calculationSHA256:detail.calculationSHA256,completeMemberDetailing:false,anchorageDesigned:false};
}
function verifyThermal(thermal){
 noApproval(thermal);assert.equal(thermal.status,'calculated');assert.equal(thermal.scope,'explicit-rc-network-sensible-transient-with-bounded-thermostats');assert.equal(thermal.numerical.converged,true);assert.equal(thermal.numerical.failure,null);assert.equal(thermal.numerical.comparisons.at(-1).converged,true);assert.equal(thermal.numerical.peakPowerConvergenceClaimed,false);assert.equal(thermal.numerical.exactSetpointCrossingTimesComputed,false);
 const c=thermal.coverage,t=thermal.results.totals;assert.equal(c.periodStatus,'partial-period');assert.equal(c.completeDeclaredPeriod,true);assert.equal(c.annualized,false);assert.equal(c.declaredHours,3);assert.equal(c.simulatedHours,3);assert.equal(c.missingOrUncomputedHours,0);for(const [key,value] of Object.entries(t))finite(value,'thermal '+key);
 near(t.storedChangeKWh,t.boundaryConductionKWh+t.airflowKWh+t.gainsKWh+t.deliveredHeatingKWh-t.deliveredCoolingKWh);assert.ok(Math.abs(t.balanceResidualKWh)<1e-8);assert.ok(t.deliveredHeatingKWh>0);assert.equal(t.deliveredCoolingKWh,0);return{simulatedHours:c.simulatedHours,deliveredHeatingKWh:t.deliveredHeatingKWh,balanceResidualKWh:t.balanceResidualKWh,annualized:false,peakPowerConvergenceClaimed:false};
}
function verifyProfessionalResults(envelopes){
 const ids=['structure.rc.detailing.straight','structure.frame3d.modal','structure.frame3d.response-spectrum','structure.frame3d.buckling','plumbing.hydraulic-network','electrical.short-circuit-coordination','hvac.building-thermal.simulate','energy.building-thermal.account'];
 assert.equal(envelopes.length,26);for(const e of envelopes){assert.match(e.inputSHA256,/^[a-f0-9]{64}$/);assert.equal(sha(canonical({inputSHA256:e.inputSHA256,result:e.result})),e.resultSHA256,'actual task result SHA '+e.result.toolId);}
 const wrappers=new Map();let finiteNumericValueCount=0;
 for(const id of ids){const matches=envelopes.filter(e=>e.result.toolId===id);assert.equal(matches.length,1,'one actual result for '+id);const wrapper=matches[0].result;wrappers.set(id,wrapper);assert.equal(wrapper.status,'calculated',id);assert.equal(wrapper.issues.some(i=>i.severity==='error'),false,id+' has no error issues');assert.ok(wrapper.limitations.length>0,id+' states its limits');assert.ok(wrapper.sources.length>0,id+' includes method sources');noApproval(wrapper);finiteNumericValueCount+=countFiniteNumbers(wrapper.results,id);}
 const get=id=>wrappers.get(id).results,modal=get('structure.frame3d.modal');assert.equal(modal.scope,'3d-linear-frame-consistent-or-explicit-mass-modal');assert.equal(modal.converged,true);assert.equal(modal.computedModeCount,modal.requestedModeCount);assert.equal(modal.modes.length,modal.computedModeCount);
 for(const m of modal.modes){for(const node of m.shape){finiteVector(node.translation,3,'modal translation');finiteVector(node.rotation,3,'modal rotation');}assert.ok(finite(m.frequency,'modal frequency')>0);assert.ok(finite(m.period,'modal period')>0);near(m.frequency*m.period,1);assert.ok(finite(m.relativeResidual,'modal residual')<=modal.execution.options.residualTolerance);}
 near(modal.massSummary.Y.physicalMass,628);assert.ok(modal.massSummary.Y.projectedMass<modal.massSummary.Y.physicalMass);
 const spectrum=get('structure.frame3d.response-spectrum'),mass=spectrum.massCheck;assert.equal(spectrum.scope,'3d-linear-frame-single-direction-response-spectrum');assert.equal(spectrum.converged,true);assert.equal(spectrum.modal.converged,true);assert.equal(spectrum.modal.computedModeCount,24);assert.equal(spectrum.combination,'CQC');assert.equal(mass.passed,true);near(mass.minimumEffectiveMassRatio,.9);near(finite(mass.cumulativePhysicalMassRatio,'spectrum effective mass ratio'),finite(mass.cumulativeEffectiveMass,'spectrum effective mass')/finite(mass.physicalMass,'spectrum physical mass'));assert.ok(mass.cumulativePhysicalMassRatio>=mass.minimumEffectiveMassRatio);assert.match(spectrum.interpretation,/unsigned component peak/);assert.ok(finite(spectrum.nodes.at(-1).displacement[1],'spectrum tip displacement')>0);for(const node of spectrum.nodes){finiteVector(node.displacement,3,'spectrum displacement');finiteVector(node.rotation,3,'spectrum rotation');}
 const buckling=get('structure.frame3d.buckling');assert.equal(buckling.scope,'3d-frame-axial-initial-stress-linear-eigenvalue-buckling');assert.equal(buckling.converged,true);assert.ok(finite(buckling.criticalLoadFactor,'buckling critical factor')>0);assert.equal(buckling.execution.nonlinearEquilibriumPerformed,false);assert.equal(buckling.execution.initialDisplacementStiffnessIncluded,false);for(const mode of buckling.modes){for(const node of mode.shape){finiteVector(node.translation,3,'buckling translation');finiteVector(node.rotation,3,'buckling rotation');}assert.ok(finite(mode.loadFactor,'buckling mode factor')>0);assert.ok(finite(mode.relativeResidual,'buckling mode residual')<=buckling.execution.options.residualTolerance);}
 const hydraulic=get('plumbing.hydraulic-network');assert.equal(hydraulic.converged,true);assert.equal(hydraulic.hydraulicallyAdmissible,true);assert.equal(hydraulic.solverModel,'damped-nodal-newton-with-link-inversion');assert.ok(hydraulic.cycleRank>0,'example actually contains a loop');assert.ok(Math.abs(finite(hydraulic.continuityResidualM3S,'hydraulic continuity residual'))<=hydraulic.tolerances.flowToleranceM3S);assert.ok(Math.abs(finite(hydraulic.energyResidualM,'hydraulic head residual'))<=hydraulic.tolerances.headToleranceM);near(hydraulic.totalBoundarySupplyM3S,.004);
 const protection=get('electrical.short-circuit-coordination');assert.equal(protection.phaseModel,'balanced-three-phase-bolted-fault-positive-sequence');assert.equal(protection.currentDefinition,'prospective-symmetrical-rms');for(const flag of ['allProvidedNumericChecksPassed','shortCircuitCalculated','continuousCurveEnvelopeCompared'])assert.equal(protection[flag],true,flag);for(const flag of ['manufacturerPairTestVerified','selectivityCertified','earthingFaultsCalculated'])assert.equal(protection[flag],false,flag);assert.ok(protection.faults.length>0);for(const fault of protection.faults){assert.ok(finite(fault.currentA,'fault current')>0);near(fault.currentA,finite(fault.phaseVoltageV,'fault phase voltage')/Math.hypot(finite(fault.resistanceOhm,'fault R'),finite(fault.reactanceOhm,'fault X')));}near(protection.faults[0].currentA,1.05*400/(Math.sqrt(3)*Math.hypot(.005,.015)));assert.ok(protection.pairChecks.length>0);for(const pair of protection.pairChecks){assert.equal(pair.status,'pass');assert.ok(finite(pair.minimumSeparationS,'protective time separation')>=finite(pair.requiredMarginS,'required separation'));assert.equal(pair.selectivityCertified,false);assert.equal(pair.manufacturerPairTestVerified,false);}
 const thermal=verifyThermal(get('hvac.building-thermal.simulate')),account=get('energy.building-thermal.account');assert.equal(account.accountingPerformed,true);verifyThermal(account.thermal);noApproval(account.energy);assert.equal(account.energy.status,'calculated');assert.equal(account.energy.coverage.annualized,false);assert.equal(account.energy.coverage.periodStatus,'partial-period');assert.equal(account.energy.coverage.suppliedHours,3);const energy=account.energy.results.totals;for(const [key,value] of Object.entries(energy))finite(value,'energy '+key);near(energy.deliveredHeatingKWh,account.thermal.results.totals.deliveredHeatingKWh);near(energy.deliveredHeatingKWh,thermal.deliveredHeatingKWh);near(energy.heatingElectricityKWh,energy.deliveredHeatingKWh/3);near(energy.gridImportKWh,energy.deliveredHeatingKWh/3+1.35);near(energy.operationalKgCO2e,energy.gridImportKWh*.5);
 const rebar=get('structure.rc.detailing.straight'),rebarSummary=verifyGeneratedProject(rebar.generatedProject,rebar);
 return{toolCount:ids.length,finiteNumericValueCount,toolStatuses:ids.map(id=>({toolId:id,status:wrappers.get(id).status})),modalFirstFrequencyHz:modal.modes[0].frequency,spectrumRetainedModes:spectrum.modal.computedModeCount,spectrumPhysicalMassRatio:mass.cumulativePhysicalMassRatio,spectrumRequiredMassRatio:mass.minimumEffectiveMassRatio,bucklingCriticalLoadFactor:buckling.criticalLoadFactor,hydraulicContinuityResidualM3S:hydraulic.continuityResidualM3S,hydraulicHeadResidualM:hydraulic.energyResidualM,shortCircuitSourceCurrentA:protection.faults[0].currentA,thermal,gridImportKWh:energy.gridImportKWh,operationalKgCO2e:energy.operationalKgCO2e,rebar:rebarSummary,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}
function verifyDelivery(bytes){
 const entries=readZIP(bytes),manifest=verifyArchiveManifest(entries),execution=jsonEntry(entries,'production-report.json'),index=jsonEntry(entries,'drawing-index.json');assert.equal(manifest.format,'tensorarchitect-production-delivery');assert.equal(manifest.engineeringApproved,false);assert.equal(manifest.readyForConstruction,false);assert.equal(execution.summary.executedCount,26);assert.equal(execution.summary.taskCount,26);assert.equal(execution.summary.calculatedCount,26);assert.equal(execution.summary.blockedCount,0);assert.equal(execution.summary.correctionCount,0);assert.equal(execution.summary.professionalSignoff,false);assert.equal(execution.summary.readyForConstruction,false);assert.ok(execution.tasks.every(t=>t.status==='calculated'));
 assert.equal(index.length,103);sameMembers(index.map(row=>row.id),[...new Set(index.map(row=>row.id))],'source drawing IDs');
 for(const sheet of index){assert.ok(entries.has(sheet.dxf));assert.ok(entries.has(sheet.svg));assert.ok(finite(sheet.primitiveCount,'drawing primitive count')>0);assert.equal(sheet.engineeringApproved,false);}
 const paths=[...entries.keys()];for(const extension of ['dxf','svg'])sameMembers(paths.filter(name=>name.startsWith('drawings/')&&name.endsWith('.'+extension)),index.map(sheet=>sheet[extension]),'source '+extension+' files');
 const cadBatches=verifyCADBatches(entries,manifest,index),newProfessionalResults=verifyProfessionalResults(execution.tasks),dxfCount=paths.filter(x=>x.endsWith('.dxf')).length,svgCount=paths.filter(x=>x.endsWith('.svg')).length,ifcPaths=paths.filter(x=>x.endsWith('.ifc')),books=paths.filter(x=>/^tasks\/.*\/calculation-book\.html$/.test(x));assert.ok(dxfCount>=103);assert.equal(dxfCount,svgCount);assert.ok(ifcPaths.length>=2);assert.equal(books.length,26);assert.ok(ifcPaths.every(p=>entries.get(p).toString('utf8').includes('IFC4')));
 const rebarTask=execution.tasks.find(t=>t.toolId==='structure.rc.detailing.straight'),rebarModelPath='tasks/'+rebarTask.id+'/generated-model.tensorarchitect-building.json',generatedProject=jsonEntry(entries,rebarModelPath);assert.deepEqual(generatedProject,rebarTask.result.results.generatedProject,'packaged generated BIM equals executed task');verifyGeneratedProject(generatedProject,rebarTask.result.results);const rebarIFCPath='tasks/'+rebarTask.id+'/generated-model.ifc',rebarIFC=entries.get(rebarIFCPath);assert.ok(rebarIFC);assert.equal((rebarIFC.toString('utf8').match(/=\s*IFCREINFORCINGBAR\s*\(/g)??[]).length,4,'four real IFC rebar entities in task model');
 const summary={fileCount:entries.size,productionDrawingCount:index.length,dxfCount,svgCount,ifcCount:ifcPaths.length,calculationBookCount:books.length,manifestHashCount:manifest.files.length,zipBytes:bytes.length,sha256:sha(bytes),cadBatches,generatedBIM:{path:rebarModelPath,sha256:sha(entries.get(rebarModelPath)),barCount:4,ifcPath:rebarIFCPath,ifcRebarEntityCount:4,ifcGeometryEquivalenceTested:false},newProfessionalResults,taskStatuses:execution.tasks.map(t=>({id:t.id,toolId:t.toolId,status:t.status}))};
 return{summary,entries,execution,index,cadBatches,rebarTask,rebarModelPath};
}
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9*Math.max(1,Math.abs(b)),`${a} != ${b}`);
let browser;
try{
 browser=await chromium.launch(launchOptions);report.browser=browser.version();
 const context=await browser.newContext({viewport:{width:1480,height:1000},acceptDownloads:true});
 assert.deepEqual(await context.cookies(),[]);await protectContext(context);
 const first=await context.request.get(origin+'/');assert.equal(first.status(),200);assert.equal(new URL(first.url()).origin,origin);verifyRemoteAsset('/',await first.body(),first.status(),first.headers());
 report.initialBuild=await readBuild(context);
 const visitor=(await context.cookies()).find(c=>c.name==='__Host-tensorarchitect-visitor');assert.ok(visitor);sensitiveValues.add(visitor.value);assert.equal(visitor.httpOnly,true);assert.equal(visitor.secure,true);assert.equal(visitor.sameSite,'Lax');assert.equal(visitor.path,'/');
 pass('Fresh anonymous visitor receives the live application directly, a secure scoped cookie, and the exact expected release without email verification',{build:report.initialBuild,cookie:{name:visitor.name,httpOnly:visitor.httpOnly,secure:visitor.secure,sameSite:visitor.sameSite,path:visitor.path}});
 const other=await browser.newContext();assert.deepEqual(await other.cookies(),[]);await protectContext(other);const otherHome=await other.request.get(origin+'/');assert.equal(otherHome.status(),200);const otherVisitor=(await other.cookies()).find(c=>c.name===visitor.name);assert.ok(otherVisitor);sensitiveValues.add(otherVisitor.value);assert.notEqual(otherVisitor.value,visitor.value);await other.close();
 pass('Two fresh anonymous contexts receive different server-signed visitor cookies without credentials',{identityValuesRecorded:false,cloudDataIsolationTested:false});
 const statusResponse=await context.request.get(origin+'/api/agent/status');assert.equal(statusResponse.status(),200);const agentStatus=await statusResponse.json();assert.equal(agentStatus.release.version,deployment.release.applicationVersion);assert.equal(agentStatus.release.sourceRevision,deployment.release.sourceRevision,'live mission source revision');assert.equal(agentStatus.release.kernelSHA256,expectedMissionWorkerSHA256,'live mission compiled Worker digest');
 const catalogueResponse=await context.request.get(origin+'/api/agent/tools');assert.equal(catalogueResponse.status(),200);const catalogue=await catalogueResponse.json(),toolIds=new Set(catalogue.tools.map(t=>t.id));
 for(const id of ['production.workspace.create','production.workspace.run','production.tools.list','production.delivery.prepare','structure.model.from-bim','structure.external.prepare','structure.external.import','structure.rc.rectangular-flexure','structure.rc.detailing.straight','structure.frame3d.modal','structure.frame3d.response-spectrum','structure.frame3d.buckling','plumbing.hydraulic-network','electrical.short-circuit-coordination','hvac.building-thermal.simulate','energy.building-thermal.account','hvac.room-load-series','electrical.distribution-tree','intelligent.network-capacity','plumbing.pressure-tree','fire.cause-effect','site.grading','architecture.schedules','architecture.egress','interiors.finishes'])assert.ok(toolIds.has(id),'deployed backend tool '+id);
 report.agentBackend={release:agentStatus.release,toolCount:catalogue.tools.length,hasProductionTools:true,modelInvoked:false};
 pass('The deployed mission backend reports the matching release and discovers all required production tools without inference',report.agentBackend);
 const page=await context.newPage();page.setDefaultTimeout(60000);page.on('pageerror',err=>report.errors.push(err.message));page.on('crash',()=>report.errors.push('Chromium renderer crashed'));
 const url=origin+'/design-production.html';
 const navigation=await page.goto(url);assert.equal(navigation.status(),200);assert.equal(page.url(),url);await page.waitForFunction(()=>document.querySelectorAll('.production-tool').length===29);
 assert.equal(await page.locator('#production-filter option').count(),11);assert.equal(await page.locator('[data-task]').count(),0);assert.ok(await page.locator('#production-synthetic').isHidden());assert.ok(await page.locator('#production-export').isDisabled());assert.ok(await page.locator('#production-report').isDisabled());const fileInputBox=await page.locator('#production-import').boundingBox();assert.ok(!fileInputBox||fileInputBox.width<=1&&fileInputBox.height<=1,'Native file input must remain visually hidden behind its labelled button');
 pass('Blank start exposes 29 actual tools and 10 professional filters without loaded sample or prior results');
 for(const scope of await page.locator('#production-filter option').evaluateAll(nodes=>nodes.map(n=>n.value).filter(x=>x!=='all'))){await page.locator('#production-filter').selectOption(scope);assert.ok(await page.locator('.production-tool').count()>0,scope);}await page.locator('#production-filter').selectOption('all');
 pass('All ten discipline filters select available tools');

 await page.locator('#production-example').click();await page.waitForFunction(()=>document.querySelectorAll('[data-task]').length===26);assert.ok(await page.locator('#production-synthetic').isVisible());assert.ok(await page.locator('#production-export').isDisabled());
 const taskMetadata=await page.locator('[data-task]').evaluateAll(nodes=>nodes.map(node=>({id:node.dataset.task,title:node.querySelector('h3').textContent,toolId:node.querySelector('small').textContent.split(' · ')[1]})));
 pass('Explicit synthetic button creates 26 configured tasks and visibly marks synthetic input',{taskCount:taskMetadata.length});
 const run=async()=>{await page.locator('#production-run').click();await page.waitForFunction(()=>!document.querySelector('#production-export').disabled);};
 await run();assert.equal(await page.locator('.production-result').count(),26);assert.equal(await page.locator('.engineering-coverage-card').count(),10);assert.match(await page.locator('#production-state').textContent(),/已执行 26 项/);
 const resultData=await page.locator('.production-result pre').evaluateAll(nodes=>nodes.map(n=>JSON.parse(n.textContent)));assert.equal(resultData.length,26);
 const value=id=>resultData.find(r=>r.result.toolId===id).result.results;
 near(value('hvac.room-load-series').systems[0].peakCoolingW,6220);near(value('electrical.distribution-tree').source.currentA,12000/(Math.sqrt(3)*400));near(value('intelligent.network-capacity').ups.runtimeHours,160/130);near(value('plumbing.pressure-tree').sourceFlowM3S,.0005);near(value('energy.operational.calculate').results.totals.operationalKgCO2e,1.75);assert.equal(value('fire.cause-effect').scenarios[0].status,'pass');
 pass('26 tasks actually execute, 10 coverage cards render and six independent numeric/logical assertions agree');
 report.newProfessionalResults=verifyProfessionalResults(resultData);pass('Eight new professional calculations have finite numeric results, explicit successful checks and preserved engineering scope limits',report.newProfessionalResults);

 for(let i=0;i<26;i++){const result=page.locator('.production-result').nth(i),details=result.locator('details').first();await details.locator('summary').click();assert.equal(await details.getAttribute('open'),'');assert.ok(await details.locator('table,pre').count()>0);await details.locator('summary').click();}
 pass('Every individual task result can be expanded to actual table or result data');
 await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:path.join(out,'desktop-sample.png')});

 const pending=page.waitForEvent('download');await page.locator('#production-export').click();const download=await pending,zipPath=path.join(out,'browser-production-delivery.zip');await download.saveAs(zipPath);
 const bytes=fs.readFileSync(zipPath),verified=verifyDelivery(bytes);report.delivery=verified.summary;
 assert.match(await page.locator('#production-files').textContent(),new RegExp(report.delivery.sha256));
 for(const envelope of resultData){const packaged=verified.execution.tasks.find(t=>t.toolId===envelope.result.toolId);assert.equal(packaged.inputSHA256,envelope.inputSHA256,'packaged input matches visible calculation');assert.equal(packaged.resultSHA256,envelope.resultSHA256,'packaged result matches visible calculation');assert.deepEqual(packaged.result,envelope.result,'packaged result equals visible calculation');}
 pass('Browser downloads 103 production drawings and 26 calculation books with outer ZIP CRC, every manifest SHA and visible-result provenance independently checked',report.delivery);
 assert.equal(await page.locator('[data-download-cad-batch]').count(),2);const cadDownloads=[];
 for(const [i,batch] of verified.cadBatches.batches.entries()){
  const button=page.locator('[data-download-cad-batch="'+i+'"]');assert.match(await button.textContent(),new RegExp(batch.drawingCount+' 张'));
  const pendingBatch=page.waitForEvent('download');await button.click();const actualDownload=await pendingBatch;assert.equal(actualDownload.suggestedFilename(),path.basename(batch.name));const savedName='browser-'+path.basename(batch.name);await actualDownload.saveAs(path.join(out,savedName));
  const actualBytes=fs.readFileSync(path.join(out,savedName));assert.deepEqual(actualBytes,verified.entries.get(batch.name),'actual clicked CAD download equals complete-delivery member '+batch.name);
  cadDownloads.push({file:savedName,sourceMember:batch.name,bytes:actualBytes.length,sha256:sha(actualBytes),drawingCount:batch.drawingCount,byteIdentical:true});
 }
 report.cadDownloads=cadDownloads;pass('Both CAD buttons download byte-identical 100+3 drawing batches; nested CRC/SHA and exact source drawing conservation hold',{downloads:cadDownloads,sourceDrawingIndexSHA256:verified.cadBatches.sourceDrawingIndexSHA256,allSourceDrawingsAccountedFor:true,conversionPerformed:false});
 const rebarMetadata=taskMetadata.find(t=>t.toolId==='structure.rc.detailing.straight'),rebarResult=value(rebarMetadata.toolId);assert.equal(rebarMetadata.id,verified.rebarTask.id);
 const pendingModel=page.waitForEvent('download');await page.locator('[data-download-generated-model="'+rebarMetadata.id+'"]').click();const modelDownload=await pendingModel,modelName='browser-'+rebarMetadata.id+'-generated-model.tensorarchitect-building.json';assert.equal(modelDownload.suggestedFilename(),rebarMetadata.id+'-generated-model.tensorarchitect-building.json');await modelDownload.saveAs(path.join(out,modelName));
 const modelBytes=fs.readFileSync(path.join(out,modelName)),downloadedModel=JSON.parse(modelBytes);assert.deepEqual(downloadedModel,rebarResult.generatedProject,'clicked BIM equals visible calculation model');assert.deepEqual(downloadedModel,jsonEntry(verified.entries,verified.rebarModelPath),'clicked BIM equals complete delivery model');
 report.generatedBIMDownload={file:modelName,bytes:modelBytes.length,sha256:sha(modelBytes),...verifyGeneratedProject(downloadedModel,rebarResult),equalsVisibleCalculation:true,equalsPackagedModel:true};pass('Generated BIM button downloads the same four native reinforcing bars, host references and calculation provenance as the visible task and complete delivery',report.generatedBIMDownload);

 await page.setViewportSize({width:390,height:844});await page.locator('.production-result').nth(6).locator('details').first().locator('summary').click();
 const dimensions=await page.evaluate(()=>({scrollWidth:document.documentElement.scrollWidth,viewportWidth:innerWidth}));await page.screenshot({path:path.join(out,'mobile-results.png')});await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:path.join(out,'mobile-sample.png')});if(dimensions.scrollWidth>dimensions.viewportWidth)report.layoutOverflow=await page.evaluate(()=>[...document.querySelectorAll('body *')].filter(el=>{const r=el.getBoundingClientRect();return r.width&&r.right>innerWidth+.5;}).slice(0,30).map(el=>({tag:el.tagName,id:el.id,className:el.className,right:el.getBoundingClientRect().right})));assert.ok(dimensions.scrollWidth<=dimensions.viewportWidth,JSON.stringify(dimensions));await page.locator('.production-result').nth(6).locator('details').first().locator('summary').click();pass('390px layout with actual report, an expanded table and ZIP hash stays within viewport',dimensions);await page.setViewportSize({width:1480,height:1000});

 // Numerical convergence alone does not satisfy the explicit effective-mass criterion.
 const spectrumMetadata=taskMetadata.find(t=>t.toolId==='structure.frame3d.response-spectrum'),spectrumTask=page.locator('[data-task="'+spectrumMetadata.id+'"]'),spectrumOrdinal=taskMetadata.findIndex(t=>t.id===spectrumMetadata.id);
 const spectrumDetails=spectrumTask.locator('details').filter({has:page.getByText('完整计算输入 JSON',{exact:true})});if(await spectrumDetails.getAttribute('open')===null)await spectrumDetails.locator('summary').click();
 const spectrumEditor=spectrumTask.locator('[data-task-field=input]'),completeSpectrumInput=await spectrumEditor.inputValue(),insufficientSpectrum=JSON.parse(completeSpectrumInput);insufficientSpectrum.options.modeCount=12;assert.equal(insufficientSpectrum.minimumEffectiveMassRatio,.9);await spectrumEditor.fill(JSON.stringify(insufficientSpectrum,null,2));assert.ok(await page.locator('#production-export').isDisabled());await run();
 const insufficientCard=page.locator('.production-result').nth(spectrumOrdinal),insufficientEnvelope=JSON.parse(await insufficientCard.locator('pre').textContent()),insufficientResult=insufficientEnvelope.result;assert.equal(insufficientResult.status,'requires-correction');assert.equal(insufficientResult.results.converged,true);assert.equal(insufficientResult.results.massCheck.passed,false);assert.ok(insufficientResult.results.massCheck.cumulativePhysicalMassRatio<.9);assert.equal(insufficientResult.results.massCheck.minimumEffectiveMassRatio,.9);assert.ok(insufficientResult.issues.some(issue=>issue.code==='insufficient-effective-mass'&&issue.severity==='error'));assert.equal(await insufficientCard.locator('.production-badge.bad').count(),1);assert.equal(sha(canonical({inputSHA256:insufficientEnvelope.inputSHA256,result:insufficientResult})),insufficientEnvelope.resultSHA256);noApproval(insufficientResult);
 pass('Twelve converged spectrum modes retain an insufficient physical mass ratio and visibly require correction without lowering the 90% criterion',{retainedModes:12,physicalMassRatio:insufficientResult.results.massCheck.cumulativePhysicalMassRatio,minimumEffectiveMassRatio:.9,numericalConverged:true,massCheckPassed:false,status:insufficientResult.status,resultSHA256:insufficientEnvelope.resultSHA256});
 if(await spectrumDetails.getAttribute('open')===null)await spectrumDetails.locator('summary').click();await spectrumEditor.fill(completeSpectrumInput);await run();const restoredSpectrum=JSON.parse(await page.locator('.production-result').nth(spectrumOrdinal).locator('pre').textContent()).result;assert.equal(restoredSpectrum.status,'calculated');assert.equal(restoredSpectrum.results.massCheck.passed,true);assert.equal(restoredSpectrum.results.modal.computedModeCount,24);await spectrumDetails.locator('summary').click();
 pass('Restoring 24 spectrum modes passes the unchanged mass criterion and regenerates the current results');

 const electrical=taskMetadata.find(t=>t.toolId==='electrical.distribution-tree'),task=page.locator('[data-task="'+electrical.id+'"]');
 await task.locator('details').filter({has:page.getByText('参数表单',{exact:true})}).locator('summary').click();
 const voltage=task.locator('[data-input-path=\'["source","voltageV"]\']');await voltage.fill('415');assert.ok(await page.locator('#production-export').isDisabled());assert.ok(await page.locator('#production-report').isDisabled());assert.equal(await page.locator('#production-files').textContent(),'');assert.equal(await page.locator('.production-result').count(),0);assert.equal(await page.locator('[data-download-cad-batch],[data-download-generated-model]').count(),0);
 await task.locator('[data-basis-task]').fill('SYNTHETIC-TEST：浏览器明确来源修订');await run();let edited=JSON.parse(await page.locator('.production-result').nth(taskMetadata.findIndex(t=>t.id===electrical.id)).locator('pre').textContent());near(edited.result.results.source.currentA,12000/(Math.sqrt(3)*415));
 pass('Numeric and source edits revoke old export immediately; rerun calculates actual changed current');

 await task.locator('details').filter({has:page.getByText('完整计算输入 JSON',{exact:true})}).locator('summary').click();
 let editor=task.locator('[data-task-field=input]');await editor.fill('{');assert.ok(await page.locator('#production-run').isDisabled());assert.ok(await page.locator('#production-export').isDisabled());assert.ok(await page.locator('#production-error').isVisible());
 // Invalid JSON may also be corrected through the still-available scalar form.
 const formDetails=task.locator('details').filter({has:page.getByText('参数表单',{exact:true})});if(await formDetails.getAttribute('open')===null)await formDetails.locator('summary').click();await task.locator('[data-input-path=\'["source","voltageV"]\']').fill('400');
 assert.ok(await page.locator('#production-run').isEnabled());assert.equal(JSON.parse(await task.locator('[data-task-field=input]').inputValue()).source.voltageV,400);await run();
 pass('Invalid JSON disables execution and export; scalar form correction clears the invalid draft and permits recalculation');

 const parameters=[{id:'qa-voltage',label:'合成源电压',discipline:'electrical',kind:'number',unit:'V',value:null,status:'missing',source:'SYNTHETIC-TEST：仅浏览器补录流程',confirmedBy:'',note:''}];
 const parameterEditor=page.locator('#production-parameters-json');await parameterEditor.locator('..').locator('summary').click();await parameterEditor.fill(JSON.stringify(parameters,null,2));await parameterEditor.press('Tab');
 await page.waitForFunction(()=>document.querySelector('[data-param="qa-voltage"][data-param-field="value"]'));
 const bindingsDetails=task.locator('details').filter({has:page.getByText('前置依赖与输入绑定',{exact:true})});if(await bindingsDetails.getAttribute('open')===null)await bindingsDetails.locator('summary').click();await task.locator('[data-task-field=bindings]').fill(JSON.stringify([{targetPath:['source','voltageV'],source:{kind:'parameter',id:'qa-voltage'},targetUnit:'V'}]));await run();
 assert.match(await page.locator('.production-result').nth(taskMetadata.findIndex(t=>t.id===electrical.id)).textContent(),/缺少参数/);assert.match(await page.locator('#production-state').textContent(),/已执行 25 项/);assert.match(await page.locator('#production-missing').textContent(),/1 项/);
 pass('A missing shared parameter blocks its dependent electrical task while 25 independent tasks still execute');
 const parameterValue=page.locator('[data-param="qa-voltage"][data-param-field="value"]');await parameterValue.fill('400');await parameterValue.press('Tab');assert.ok(await page.locator('#production-export').isDisabled());assert.match(await page.locator('#production-missing').textContent(),/0 项/);await run();assert.match(await page.locator('#production-state').textContent(),/已执行 26 项/);
 pass('Entering a provisional shared parameter clears the missing value and restores the dependent calculation');

 await page.locator('#production-save').click();await page.waitForFunction(()=>document.querySelector('#production-save-state').textContent.includes('已保存'));
 await page.reload();await page.waitForFunction(()=>document.querySelectorAll('.production-tool').length===29);assert.equal(await page.locator('[data-task]').count(),0);await page.locator('#production-restore').click();await page.waitForFunction(()=>document.querySelectorAll('[data-task]').length===26);assert.ok(await page.locator('#production-export').isDisabled());assert.ok(await page.locator('#production-report').isDisabled());assert.equal(await page.locator('.production-result').count(),0);assert.equal(await page.locator('[data-param="qa-voltage"][data-param-field="value"]').inputValue(),'400');
 const restoredJSON=JSON.parse(await page.locator('[data-task="'+electrical.id+'"] [data-task-field=input]').inputValue());assert.equal(restoredJSON.source.voltageV,400);assert.match(await page.locator('[data-task="'+electrical.id+'"] [data-basis-task]').inputValue(),/浏览器明确来源修订/);
 pass('IndexedDB save and full page reload restore inputs and corrected drafts but never computed results');

 await page.waitForLoadState('networkidle');await Promise.all(responseTasks);report.finalBuild=await readBuild(context);assert.deepEqual(report.finalBuild,report.initialBuild);
 assert.deepEqual(report.errors,[]);assert.ok(report.requests.every(r=>['GET','HEAD'].includes(r.method)));pass('No uncaught page errors, inference requests, unexpected origins or remote writes');
 pass('Live release stayed unchanged and every requested static response matched the frozen deployment manifest',{sourceFileCount:Object.keys(report.remoteSourceHashes).length});
 report.status='passed';
}catch(err){report.status='failed';report.failure=err.stack;process.exitCode=1;}
finally{
 report.finishedAt=new Date().toISOString();
 if(browser)for(const context of browser.contexts()){try{for(const cookie of await context.cookies())sensitiveValues.add(cookie.value);}catch{}}
 fs.writeFileSync(path.join(out,'checks.json'),redact(JSON.stringify(report,null,2))+'\n');
 if(report.status==='failed')console.error(redact(report.failure??'Browser acceptance failed'));
 if(browser)await browser.close();
 console.log(JSON.stringify({status:report.status,checks:report.checks.length,delivery:report.delivery,report:path.join(out,'checks.json')}));
}
