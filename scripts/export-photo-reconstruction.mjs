/** Export one normalized photo reconstruction snapshot through the browser kernel.
 * Local CLI only: no model-provider request, no fallback to a recognized project.
 */
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {createPhotoStairProject, normalizePhotoStairProject, buildPhotoStairModel,
  exportPhotoStairSVG, exportPhotoStairDXF, exportPhotoStairOBJ,
  exportPhotoStairDAE, photoStairReview} from '../dist/core/photo-reconstruction.js';

export function exportPhotoReconstruction({project, outputDirectory}) {
  const normalized = normalizePhotoStairProject(project);
  const model = buildPhotoStairModel(normalized);
  const out = path.resolve(outputDirectory);
  fs.mkdirSync(out, {recursive: true});
  const written = [];
  const write = (name, content) => {fs.writeFileSync(path.join(out, name), content);written.push(name);};
  const json = (name, value) => write(name, JSON.stringify(value, null, 2) + '\n');
  json('stair-project.json', normalized);
  json('stair-model.json', model);
  json('stair-review.json', photoStairReview(normalized));
  write('stair-model.obj', exportPhotoStairOBJ(normalized));
  write('stair-model.dae', exportPhotoStairDAE(normalized));
  write('stair-drawings.dxf', exportPhotoStairDXF(normalized));
  for (const view of ['plan','elevation','section','railing','isometric']) {
    write('stair-' + view + '.svg', exportPhotoStairSVG(normalized, view));
  }
  const quote = value => '"' + String(value).replaceAll('"','""') + '"';
  const rows = [['parameter','value','status','source','evidence_ids'],
    ...Object.entries(normalized.parameters).map(([key, p]) => [key,p.value,p.status,p.source,p.evidenceIds.join(';')])];
  write('stair-parameters.csv', '\ufeff' + rows.map(row=>row.map(quote).join(',')).join('\n') + '\n');
  const inputSHA256 = createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
  const files = Object.fromEntries(written
    .sort().map(name=>{const bytes=fs.readFileSync(path.join(out,name));return [name,{bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')}];}));
  const receipt = {format:'tensorarchitect-photo-stair-export',version:1,inputSHA256,
    units:'mm',objectCount:model.objects.length,constructionReady:false,
    execution:'same-source-parametric-geometry-and-drawing-export',files,
    limitations:['Dimensions retain their evidence status.','No photogrammetry or automatic metric recovery was executed by this exporter.','No structural reinforcement, anchors, loads or construction approval.']};
  json('stair-export.json', receipt);
  return receipt;
}

if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const args=process.argv.slice(2);let input=null,out=null,demo=false;
  for(let i=0;i<args.length;i++) {
    if(args[i]==='--project') input=args[++i];
    else if(args[i]==='--out') out=args[++i];
    else if(args[i]==='--assumed-demo') demo=true;
    else throw new Error('Usage: node scripts/export-photo-reconstruction.mjs (--project FILE | --assumed-demo) --out DIRECTORY');
  }
  if(!out || Boolean(input)===demo) throw new Error('Select exactly one project JSON or --assumed-demo, and an output directory.');
  const project=demo?createPhotoStairProject():JSON.parse(fs.readFileSync(path.resolve(input),'utf8'));
  console.log(JSON.stringify(exportPhotoReconstruction({project,outputDirectory:out})));
}
