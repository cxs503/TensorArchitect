/** Local file adapter; integration owner supplies authorized inputs and a new output directory. */
import fs from 'node:fs/promises';
import path from 'node:path';
import {deliverReviewedFloors} from '../../dist/core/source-adapters/reviewed-floor-delivery.js';
const [project,admission,expected,out,...pairs]=process.argv.slice(2);
if(!out||!expected||!pairs.length||pairs.length%2)throw new Error('Usage: node reviewed-floor-delivery.mjs PROJECT ADMISSION ADMISSION_SHA NEW_OUT SOURCE REPORT [SOURCE REPORT ...]');
const inputs=[];
for(let i=0;i<pairs.length;i+=2)inputs.push({sourceBytes:await fs.readFile(pairs[i]),reportText:await fs.readFile(pairs[i+1],'utf8')});
const result=await deliverReviewedFloors(await fs.readFile(project,'utf8'),await fs.readFile(admission,'utf8'),expected,inputs);
await fs.mkdir(out);
for(const f of result.files){if(path.basename(f.name)!==f.name)throw new Error('Unexpected output path');await fs.writeFile(path.join(out,f.name),f.content,{flag:'wx'});}
console.log(JSON.stringify({projectId:result.model.id,revision:result.model.revision,objects:result.manifest.mapping.length,files:result.files.length,engineeringApproved:false}));
