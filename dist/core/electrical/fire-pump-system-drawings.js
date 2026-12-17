/** WP-014: conditional pump duty, distribution tree and alarm logic review drawings.
 * Diagram coordinates are schematic millimetres; never installation routes or measured feedback. */
import {runFirePumpPowerHandoff,firePumpPowerCSV} from './fire-pump-power-handoff.js';
import {exportProductionSheetDXF} from '../production-drawings.js';
import {csv,validateFileNames} from '../production-data.js';
const number=v=>Number.isFinite(v)?v:null;
const fmt=v=>number(v)===null?'UNKNOWN':v.toPrecision(7);
const safe=v=>typeof v==='string'&&(/^\s*[=+@-]|^[\t\r\n]/.test(v))?"'"+v:v;
const table=(name,keys,rows)=>({name,mime:'text/csv',content:csv([keys,...rows.map(r=>keys.map(k=>safe(r[k])))])});
export function buildFirePumpSystemDrawings(input){
 const review=runFirePumpPowerHandoff(input),circuits=[],commands=[],checks=[],drawings=[],files=[];
 for(const [index,row] of review.rows.entries()){
  const fileName='fire-pump-system-'+(index+1)+'.dxf',p=[];
  const label=(value,at,layer='TEXT')=>p.push({type:'text',value,at,size:85,layer});
  const line=(a,b,layer='SYSTEM')=>p.push({type:'line',a,b,layer});
  const node=(at)=>p.push({type:'circle',center:at,radius:35,layer:'GEOMETRY'});
  label('FIRE PUMP CONDITIONAL RUNNING / '+row.id+' / '+review.revisionId,[0,0],'NOTE');
  label('SCHEMATIC ONLY / NOT INSTALLATION ROUTE / NOT FOR CONSTRUCTION',[0,-160],'NOTE');
  label('RESULT '+row.status+'; feedback NOT VERIFIED; starting NOT CHECKED',[0,-320],'NOTE');
  const e=row.electrical,c=row.control,scene=c?.results?.scenarios?.[0],positions=new Map();
  let powerEdges=0,logicEdges=0;
  if(e){
   const root=e.input.source.id;
   positions.set(root,[0,-750]);node(positions.get(root));
   label(root+' '+fmt(e.results.source.apparentPowerVA)+' VA',[90,-750]);
   // Separate rows keep labels readable; x encodes topological depth, not distance.
   const depths=new Map([[root,0]]);
   for(const [j,b] of e.results.circuits.entries()){
    if(!depths.has(b.parentId))throw new Error('electrical result not in parent-first order');
    const depth=depths.get(b.parentId)+1,at=[depth*1600,-1200-j*500];depths.set(b.id,depth);positions.set(b.id,at);
    line(positions.get(b.parentId),at);node(at);powerEdges++;
    label(b.id+' '+fmt(b.currentA)+' A / '+fmt(b.receivingVoltageV)+' V',[at[0]+90,at[1]]);
    label('P='+fmt(b.realPowerW)+' W / rating='+fmt(b.ratingA)+' A',[at[0]+90,at[1]-145]);
    const v={sceneId:row.id,revisionId:review.revisionId,fileName,circuitId:b.id,parentId:b.parentId,selectedPumpCircuit:b.id===row.mapping?.circuitId,currentA:number(b.currentA),receivingVoltageV:number(b.receivingVoltageV),realPowerW:number(b.realPowerW),reactivePowerVar:number(b.reactivePowerVar),ratingA:number(b.ratingA),ampacityA:number(b.ampacityA),voltageDropV:number(b.voltageDropV),cumulativeVoltageDropV:number(b.cumulativeVoltageDropV),xMm:at[0],yMm:at[1],parentXMm:positions.get(b.parentId)[0],parentYMm:positions.get(b.parentId)[1]};
    circuits.push(v);
   }
   for(const ch of e.results.checks)checks.push({sceneId:row.id,revisionId:review.revisionId,fileName,checkId:ch.id,status:ch.status});
  }else label('ELECTRICAL CALCULATION UNKNOWN / NO VALIDATED TREE',[0,-750],'NOTE');
  const y=-1700-(e?.results.circuits.length??0)*500;
  label('ALARM LOGIC (DECLARED, NOT FIELD FEEDBACK)',[0,y],'NOTE');
  if(scene&&c){
   const triggered=new Set(scene.triggeredRuleIds),active=new Set(scene.activeSignalIds),out=new Map(scene.outputs.map(o=>[o.outputId,o]));
   for(const [j,m] of c.results.matrix.entries()){
    const yj=y-450-j*450,a=[0,yj],b=[3500,yj],d=[7000,yj],o=out.get(m.outputId),valid=!c.results.invalidRuleIds.includes(m.ruleId)&&!!o;
    node(a);node(b);node(d);
    if(valid){line(a,b);line(b,d);logicEdges+=2;}
    label(m.signals,[a[0]+90,yj+100]);
    label(m.ruleId+' '+m.operator+' '+(triggered.has(m.ruleId)?'TRIGGERED':'NOT TRIGGERED'),[b[0]+90,yj+100]);
    label(m.outputId+' '+m.state+' '+fmt(m.delaySeconds)+' s',[d[0]+90,yj+100]);
    label(!valid?'INVALID RULE':o.conflict?'CONFLICT':o.commanded?'COMMAND '+o.state:'NO COMMAND / SAFE STATE',[d[0]+90,yj-140],'NOTE');
    commands.push({sceneId:row.id,revisionId:review.revisionId,fileName,ruleId:m.ruleId,signals:m.signals,activeSignalIds:[...active].join(';'),operator:m.operator,outputId:m.outputId,declaredState:m.state,triggered:triggered.has(m.ruleId),valid,actualState:o?.state??null,commanded:o?.commanded??null,conflict:o?.conflict??null,actualDelaySeconds:o?.delaySeconds??null,selectedPumpOutput:m.outputId===row.mapping?.outputId});
   }
  }else label('CONTROL CALCULATION UNKNOWN',[0,y-450],'NOTE');
  const footer=y-950-(c?.results.matrix.length??0)*450;
  label('PUMP CIRCUIT '+(row.mapping?.circuitId??'UNKNOWN')+' / CONTROL OUTPUT '+(row.mapping?.outputId??'UNKNOWN'),[0,footer],'NOTE');
  label('PUMP RUNNING '+fmt(row.peakRunningW)+' W / '+fmt(row.circuitCurrentA)+' A / COMMAND '+(row.command?.status??'UNKNOWN'),[0,footer-150],'NOTE');
  files.push({name:fileName,mime:'application/dxf',content:exportProductionSheetDXF({primitives:p})});
  drawings.push({sceneId:row.id,revisionId:review.revisionId,fileName,powerEdges,logicEdges,status:row.status,electricalAvailable:!!e,controlAvailable:!!scene});
 }
 files.push({name:'fire-pump-scenarios.csv',mime:'text/csv',content:firePumpPowerCSV(review)});
 files.push(table('fire-pump-circuits.csv',['sceneId','revisionId','fileName','circuitId','parentId','selectedPumpCircuit','currentA','receivingVoltageV','realPowerW','reactivePowerVar','ratingA','ampacityA','voltageDropV','cumulativeVoltageDropV','xMm','yMm','parentXMm','parentYMm'],circuits));
 files.push(table('fire-pump-command-matrix.csv',['sceneId','revisionId','fileName','ruleId','signals','activeSignalIds','operator','outputId','declaredState','triggered','valid','actualState','commanded','conflict','actualDelaySeconds','selectedPumpOutput'],commands));
 files.push(table('fire-pump-electrical-checks.csv',['sceneId','revisionId','fileName','checkId','status'],checks));
 validateFileNames(files);
 return {schema:'tensorarchitect.fire-pump-system-drawings/1',review,drawings,circuits,commands,checks,files,status:review.status,sourceModelBound:false,physicalRoutingVerified:false,feedbackVerified:false,engineeringApproved:false,readyForConstruction:false,limitations:['Schematic topology from actual computed distribution tree and declared alarm matrix. Drawing coordinates are not BIM installation geometry. Missing electrical or control results are explicitly marked unknown. No measured commands, starts, protection coordination, CAD application receiving or project approval.']};
}

/** Immutable input and editable-file receipt. The caller supplies a trusted input digest;
 * this does not establish a BIM association or professional acceptance. */
import {checkJSON,plain,hashJSON,sha256,utf8,canonicalJSON} from '../production-data.js';
async function drawingFileManifest(files){
 if(!Array.isArray(files)||files.length>28)throw new TypeError('bounded drawing files required');
 validateFileNames(files);
 return Promise.all(files.map(async f=>{
  plain(f,['name','mime','content'],'drawing file');
  if(typeof f.content!=='string'||!['application/dxf','text/csv'].includes(f.mime))throw new TypeError('invalid editable file');
  return {name:f.name,mime:f.mime,bytes:utf8.encode(f.content).length,sha256:await sha256(f.content)};
 }));
}
export async function buildFirePumpDrawingReceipt(raw){
 checkJSON(raw);plain(raw,['input','expectedInputSHA256'],'drawing receipt input');
 const input=structuredClone(raw.input),expected=raw.expectedInputSHA256;
 if(typeof expected!=='string'||! /^[0-9a-f]{64}$/.test(expected))throw new TypeError('trusted input SHA256 required');
 const inputSHA256=await hashJSON(input);
 if(inputSHA256!==expected)throw new RangeError('stale drawing input');
 const result=buildFirePumpSystemDrawings(input);
 const manifest={schema:'tensorarchitect.fire-pump-drawing-receipt/1',inputSHA256,revisionId:result.review.revisionId,files:await drawingFileManifest(result.files)};
 return {...result,manifest,inputDigestVerified:true,sourceModelBound:false};
}
export async function verifyFirePumpDrawingReceipt(raw){
 checkJSON(raw);plain(raw,['input','expectedInputSHA256','manifest','files'],'drawing receiving input');
 const snapshot=structuredClone(raw);
 const expected=await buildFirePumpDrawingReceipt({input:snapshot.input,expectedInputSHA256:snapshot.expectedInputSHA256});
 if(canonicalJSON(snapshot.manifest)!==canonicalJSON(expected.manifest))throw new RangeError('drawing manifest mismatch');
 const actual=await drawingFileManifest(snapshot.files);
 if(canonicalJSON(actual)!==canonicalJSON(expected.manifest.files))throw new RangeError('drawing file mismatch');
 return {inputSHA256:expected.manifest.inputSHA256,fileCount:actual.length,byteCount:actual.reduce((a,f)=>a+f.bytes,0),byteIdentityVerified:true,sourceModelBound:false,engineeringApproved:false,readyForConstruction:false};
}
