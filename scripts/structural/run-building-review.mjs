#!/usr/bin/env node
/** Usage: node scripts/structural/run-building-review.mjs INPUT.json NEW-REPORT.json [PACKET.json]
 * INPUT = current design production workspace or building project (metres).
 * PACKET = {review, conditions, geometrySources} from reviewed-floor-coupled,
 * review alone for topology, or {roomLinks} bound to the current project SHA.
 * Bad packet -> nonzero exit and an inventory with no accepted calculation.
 * Never overwrite an existing input, report or project.
 */
import {readFile,writeFile} from 'node:fs/promises';
import {buildBuildingReview} from '../../dist/core/structural/building-review.js';
import {hashJSON} from '../../dist/core/production-data.js';

const [inputPath,outputPath,packetPath,...rest]=process.argv.slice(2);
if(!inputPath||!outputPath||rest.length)throw new Error('Expected INPUT.json NEW-REPORT.json [PACKET.json]');
const read=async path=>JSON.parse(await readFile(path,'utf8'));
const input=await read(inputPath);
let result,packet;
if(packetPath){
  try{
    packet=await read(packetPath);
    result=await buildBuildingReview(input,packet);
  }catch(error){
    // Preserve an independently valid topology if only the load or geometry
    // packet failed. Stale topology may never survive this fresh BIM audit.
    let retained,reviewFailure=null;
    if(packet?.review){
      try{retained=await buildBuildingReview(input,{review:packet.review});}
      catch(e){reviewFailure={name:e.name,message:e.message};}
    }
    retained??=await buildBuildingReview(input);
    const {reviewSHA256,...prior}=retained;
    const rejected={...prior,stage:'packet-rejected',packetSHA256:null,
      failure:{name:error.name,message:error.message,reviewFailure},
      retained:{stage:prior.stage,packetSHA256:prior.packetSHA256,reviewSHA256}};
    result={...rejected,reviewSHA256:await hashJSON(rejected)};
    process.exitCode=2;
  }
}else result=await buildBuildingReview(input);
await writeFile(outputPath,JSON.stringify(result)+'\n',{flag:'wx',mode:0o600});
console.log(JSON.stringify({stage:result.stage,coverage:result.coverage,wholeBuildingVerified:false}));

