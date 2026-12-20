/** WP-012: replay terminal installation reports from one opening/route input. */
import {checkJSON,plain,hashJSON,sha256,utf8,json,validateFileNames} from '../production-data.js';
import {buildRoomTerminalPipeRoute} from './room-terminal-pipe-route.js';
import {buildRoomTerminalWaterDuty} from './room-terminal-water-duty.js';
import {buildRoomTerminalPenetration} from './room-terminal-penetration.js';
import {buildRoomTerminalClearance} from './room-terminal-clearance.js';
import {buildRoomTerminalCondensateDuty} from './room-terminal-condensate-duty.js';
const prefix='room-coordination/terminal-installation/';
export async function buildRoomTerminalInstallationDelivery(raw){
 checkJSON(raw);plain(raw,['routeInput','water','penetration','clearance','condensate'],'terminal installation input');
 const input=structuredClone(raw),routeInput=input.routeInput,openingInput=routeInput.openingInput;
 const route=await buildRoomTerminalPipeRoute(routeInput),association={...route.association,installationInputSHA256:await hashJSON(input)};
 const files=[],sections=[];
 const add=(name,content,mime='application/json')=>files.push({name:prefix+name,content,mime});
 const addReport=(name,report,tables)=>{
  if(report.association.projectSHA256!==association.projectSHA256||report.association.inputSHA256!==association.inputSHA256||report.association.sourceRevision!==association.sourceRevision||report.association.conditionId!==association.conditionId||(report.association.routeInputSHA256!==undefined&&report.association.routeInputSHA256!==association.routeInputSHA256))throw new RangeError('mixed installation dependency');
  const names=[name+'.json'];add(names[0],report.calculationJSON);
  for(const [filename,content] of tables)if(content!==null){names.push(filename);add(filename,content,'text/csv');}
  const rowStatusCounts={};for(const row of report.rows??[])rowStatusCounts[row.status]=(rowStatusCounts[row.status]??0)+1;
  sections.push({section:name,status:'replayed-not-approved',coverage:report.coverage,rowStatusCounts,files:names.map(n=>prefix+n)});
 };
 const omitted=name=>sections.push({section:name,status:'not-requested',coverage:null,files:[]});
 add('input.json',json(input));addReport('pipe-route',route,[['pipe-route.csv',route.routeCSV]]);
 if(input.water!==undefined){plain(input.water,['pairs'],'installation water');const r=await buildRoomTerminalWaterDuty({routeInput,pairs:input.water.pairs});addReport('water',r,[['water.csv',r.waterCSV]]);}else omitted('water');
 if(input.penetration!==undefined){plain(input.penetration,['inventories'],'installation penetration');const r=await buildRoomTerminalPenetration({routeInput,inventories:input.penetration.inventories});addReport('penetration',r,[['penetration.csv',r.penetrationCSV]]);}else omitted('penetration');
 if(input.clearance!==undefined){plain(input.clearance,['checks'],'installation clearance');const r=await buildRoomTerminalClearance({routeInput,checks:input.clearance.checks});addReport('clearance',r,[['clearance.csv',r.clearanceCSV]]);}else omitted('clearance');
 if(input.condensate!==undefined){plain(input.condensate,['densityKgM3','densitySource','topology','bindings','backgroundInflows','hydraulics'],'installation condensate');const r=await buildRoomTerminalCondensateDuty({openingInput,...input.condensate});addReport('condensate',r,[['condensate-terminal.csv',r.terminalCSV],['condensate-nodes.csv',r.nodeCSV]]);}else omitted('condensate');
 const manifest={schema:'tensorarchitect.room-terminal-installation-delivery/1',association,sections,files:await Promise.all(files.map(async f=>({name:f.name,mime:f.mime,bytes:utf8.encode(f.content).length,sha256:await sha256(f.content)}))),engineeringApproved:false,readyForConstruction:false,limitations:['Specialist candidate reports only; replayed means executed, not passed. Inspect individual results and unrequested sections. No combined cross-check of insulation or full coverage, electrical integration, approved quantities, drawings or construction acceptance.']};
 add('index.json',json(manifest));validateFileNames(files);return {manifest,files};
}
export async function verifyRoomTerminalInstallationDelivery(raw,receipt){const current=await buildRoomTerminalInstallationDelivery(raw);if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered installation delivery');return current;}
