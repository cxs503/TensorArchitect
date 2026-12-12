/** Local source-bound admission into the current native model; no private inputs by worker. */
import fs from 'node:fs/promises';
import path from 'node:path';
import {deliverReviewedGrids} from '../../dist/core/source-adapters/reviewed-grid-delivery.js';
const [project,decision,digest,source,report,out,...extra]=process.argv.slice(2);
if(!out||extra.length)throw Error('Usage: node reviewed-grid-delivery.mjs PROJECT DECISION DECISION_SHA SOURCE REPORT NEW_OUT');
const result=await deliverReviewedGrids(await fs.readFile(project,'utf8'),await fs.readFile(decision,'utf8'),digest,await fs.readFile(source),await fs.readFile(report,'utf8'));
await fs.mkdir(out);
for(const f of result.files){if(path.basename(f.name)!==f.name)throw Error('Unexpected output path');await fs.writeFile(path.join(out,f.name),f.content,{flag:'wx'});}
console.log(JSON.stringify({revision:result.model.revision,grids:result.manifest.mapping.length,files:result.files.length,engineeringApproved:false}));
